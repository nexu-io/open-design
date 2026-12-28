import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import {
  ARCHIVE_QUOTAS, buildSourceArchiveKey, computeArchiveManifestHash, createMemoryUploadTokenStore,
  deleteImportedCloudProject, finalizeArchiveImport, handleArchiveRequest, negotiateArchiveImport,
  uploadArchiveBlob, type ArchiveDependencies,
} from '../src/archive/index.js';
import type { DesignAuthContext } from '../src/contracts/auth.js';
import { CloudError } from '../src/contracts/errors.js';
import type { QueryResultRow, TransactionalDb } from '../src/db/types.js';
import { ShelfError } from '../src/shelf/client.js';
import { createMockAuthorizeDesign } from './helpers/fake-auth.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

const context: DesignAuthContext = {
  appUserId: 'user', workspaceMemberId: 'member', workspaceId: 'ws', role: 'member',
  workspaceType: 'team', membershipVersion: null, effectiveWriteAccess: 'writable',
};
const body = Buffer.from('hello');
const sha256 = createHash('sha256').update(body).digest('hex');
const file = { path: 'index.html', blobSha256: sha256, sizeBytes: body.length, contentType: 'text/html' };
const input = { workspaceId: 'ws', sourceProjectId: 'desktop', title: 'Hello', files: [file] };
const blob = { workspaceId: 'ws', sha256, body };

function memoryDb() {
  const projects: QueryResultRow[] = [];
  const versions: QueryResultRow[] = [];
  let pending = Promise.resolve();
  const db: TransactionalDb = {
    async query<R extends QueryResultRow>(sql: string, args: readonly unknown[] = []) {
      const rows = (result: QueryResultRow[]) => ({ rows: result as R[], rowCount: result.length });
      if (sql.startsWith('INSERT INTO design_projects')) {
        const columns = sql.match(/\(([^)]+)\)/)![1]!.split(',').map(name => name.trim());
        const row = Object.fromEntries(columns.map((name, i) => [name, args[i]]));
        if (projects.some(p => !p.deleted_at && p.workspace_id === row.workspace_id &&
            p.owner_member_id === row.owner_member_id && p.source_archive_key === row.source_archive_key)) {
          throw Object.assign(new Error('duplicate archive'), { code: '23505' });
        }
        projects.push(row);
        return rows([row]);
      }
      if (sql.startsWith('INSERT INTO design_project_versions')) {
        assert.match(sql, /'import'/);
        versions.push({ id: args[0], project: args[1], revision: args[2], files: JSON.parse(String(args[6])) });
        return rows([]);
      }
      if (sql.startsWith('UPDATE design_publications')) return rows([]);
      assert.match(sql, /deleted_at IS NULL/);
      const active = projects.filter(p => p.workspace_id === args[0] && !p.deleted_at && p.source_archive_key);
      if (sql.includes('source_archive_key = $3')) {
        return rows(active.filter(p => p.owner_member_id === args[1] && p.source_archive_key === args[2]));
      }
      const matches = active.filter(p => p.project_id === args[1]);
      if (sql.startsWith('UPDATE')) {
        assert.match(sql, /SET deleted_at = NOW\(\)/);
        for (const p of matches) {
          assert.equal(p.owner_member_id, args[2]);
          p.deleted_at = new Date();
        }
      } else assert.match(sql, /^SELECT/);
      return rows(matches);
    },
    async withTransaction(fn) {
      // Serialize writes so a losing transaction cannot roll back the winner's version.
      const previous = pending;
      let release!: () => void;
      pending = new Promise<void>(resolve => { release = resolve; });
      await previous;
      const before = [projects.length, versions.length] as const;
      try {
        return await fn(db);
      } catch (error) {
        projects.length = before[0];
        versions.length = before[1];
        throw error;
      } finally {
        release();
      }
    },
  };
  return { db, projects, versions };
}

function setup() {
  const shelf = createMemoryShelf();
  const harness = memoryDb();
  const deps: ArchiveDependencies = { shelf, db: harness.db, authorize: createMockAuthorizeDesign(context) };
  return { ...harness, shelf, deps };
}

test('canonical manifest hash, unique CAS probes, zero-copy finalize and replay', async t => {
  const { deps, shelf, projects, versions } = setup();
  const probes = t.mock.method(shelf, 'headBlob');
  const create = t.mock.method(shelf, 'createProject');
  const files = [file, { ...file, path: 'copy.html' }];
  const manifest = { ...input, files };
  const key = buildSourceArchiveKey('desktop', computeArchiveManifestHash([...files].reverse()));
  assert.match(key, /^desktop:[a-f0-9]{64}$/);
  assert.deepEqual(await negotiateArchiveImport(deps, manifest), {
    status: 'upload_required', sourceArchiveKey: key, missingBlobSha256s: [sha256],
  });
  assert.equal(probes.mock.callCount(), 1);
  await assert.rejects(finalizeArchiveImport(deps, manifest), { code: 'CONFLICT', message: 'Missing uploaded archive blobs' });
  assert.equal(projects.length, 0);
  await uploadArchiveBlob(deps, blob);
  assert.equal((await negotiateArchiveImport(deps, manifest)).status, 'ready_to_finalize');
  const { project } = await finalizeArchiveImport(deps, manifest);
  assert.equal(project.project_mode, 'editable');
  assert.equal(project.visibility, 'private');
  assert.equal(project.shelf_scope_path, '');
  assert.deepEqual(versions, [{ id: project.current_version_id, project: project.project_id, revision: '1', files }]);
  const request = create.mock.calls.at(-1)!.arguments[0];
  assert.equal('scopePath' in request, false);
  assert.equal(request.files, undefined);
  assert.deepEqual(request.wireFiles, files.map(({ path, blobSha256, contentType }) => ({ path, blobSha256, contentType })));
  assert.equal((await negotiateArchiveImport(deps, manifest)).status, 'already_imported');
  assert.equal((await finalizeArchiveImport(deps, manifest)).project.project_id, project.project_id);
  assert.equal(create.mock.callCount(), 2);
  assert.equal(probes.mock.callCount(), 2);
  assert.equal(shelf.blobs.size, 1);
  assert.equal(versions.length, 1);
});

test('concurrent finalizers recover the unique-index winner', async () => {
  const { deps, projects, versions } = setup();
  await uploadArchiveBlob(deps, blob);
  const results = await Promise.all([finalizeArchiveImport(deps, input), finalizeArchiveImport(deps, input)]);
  assert.deepEqual(results.map(r => r.status).sort(), ['already_imported', 'imported']);
  assert.equal(results[0].project.project_id, results[1].project.project_id);
  assert.equal(projects.length, 1);
  assert.equal(versions.length, 1);
});

test('both stages reject traversal, sensitive components, duplicates and malformed metadata', async () => {
  const { deps } = setup();
  for (const stage of [negotiateArchiveImport, finalizeArchiveImport]) {
    for (const path of ['', '/a', 'a\\b', '.', '..', 'a/../b', './a', 'a//b', 'a/', 'x\0z', 'x\ny',
      '.env', '.env.local', 'src/.git/config', 'dir/.SSH/x', 'server.pem', 'a.KEY', 'id_rsa.pub',
      'tmp/id_ed25519_backup', 'credentials.json', '.npmrc', 'sub/.netrc']) {
      await assert.rejects(stage(deps, { ...input, files: [file, { ...file, path }] }), { code: 'INVALID_ARGUMENT' }, path);
    }
    for (const files of [[], [file, file], [{ ...file, sizeBytes: -1 }], [{ ...file, blobSha256: 'bad' }]]) {
      await assert.rejects(stage(deps, { ...input, files }), { code: 'INVALID_ARGUMENT' });
    }
  }
  await assert.rejects(finalizeArchiveImport(deps, { ...input, entryPath: 'absent' }), { code: 'INVALID_ARGUMENT' });
});

test('file, aggregate and count quotas include repeated CAS references and check stored sizes', async () => {
  const { deps, projects } = setup();
  assert.deepEqual(ARCHIVE_QUOTAS, { maxFileBytes: 104857600, maxProjectBytes: 268435456, maxFilesCount: 2000 });
  const twice = { ...input, files: [file, { ...file, path: 'copy' }] };
  await uploadArchiveBlob(deps, blob);
  deps.quotas = { maxFilesCount: 1 };
  await assert.rejects(negotiateArchiveImport(deps, twice), { code: 'QUOTA_EXCEEDED' });
  deps.quotas = { maxProjectBytes: 9 };
  await assert.rejects(finalizeArchiveImport(deps, twice), { code: 'PAYLOAD_TOO_LARGE' });
  deps.quotas = { maxFileBytes: 4 };
  await assert.rejects(negotiateArchiveImport(deps, input), { code: 'PAYLOAD_TOO_LARGE' });
  await assert.rejects(finalizeArchiveImport(deps, { ...input, files: [{ ...file, sizeBytes: 1 }] }),
    { code: 'PAYLOAD_TOO_LARGE' });
  assert.equal(projects.length, 0);
});

test('streaming stops at overflow, rejects bad digests and maps Shelf failures', async () => {
  const { deps, shelf } = setup();
  deps.quotas = { maxFileBytes: 5 };
  async function* overflow() {
    yield body;
    yield Buffer.from('!');
    assert.fail('read past quota');
  }
  await assert.rejects(uploadArchiveBlob(deps, { ...blob, body: overflow() }), { code: 'PAYLOAD_TOO_LARGE' });
  for (const digest of ['bad', '0'.repeat(64)]) {
    await assert.rejects(uploadArchiveBlob(deps, { ...blob, sha256: digest }), { code: 'INVALID_ARGUMENT' });
  }
  assert.equal(shelf.blobs.size, 0);
  const stream = new ReadableStream<Uint8Array>({ start(c) {
    c.enqueue(body.subarray(0, 2));
    c.enqueue(body.subarray(2));
    c.close();
  } });
  await uploadArchiveBlob(deps, { ...blob, body: stream });
  assert.deepEqual(Buffer.from(shelf.blobs.get(sha256)!), body);
  shelf.uploadBlob = async () => { throw new ShelfError(503, 'down', 'down'); };
  await assert.rejects(uploadArchiveBlob(deps, blob), { code: 'SHELF_UNAVAILABLE' });
});

test('token scope, expiry and member-wide revocation are isolated', () => {
  let now = 100;
  const store = createMemoryUploadTokenStore(() => now);
  const token = store.issueToken(context, 10);
  for (const field of ['appUserId', 'workspaceId', 'workspaceMemberId']) {
    assert.throws(() => store.verifyToken(token, { ...context, [field]: 'other' }), { code: 'UNAUTHORIZED' });
  }
  now += 10;
  assert.throws(() => store.verifyToken(token, context), { code: 'UNAUTHORIZED' });
  const other = { ...context, workspaceId: 'other' };
  const sibling = store.issueToken(other);
  const tokens = [store.issueToken(context), store.issueToken(context)];
  store.revokeMemberTokens(context);
  for (const value of tokens) assert.throws(() => store.verifyToken(value, context), { code: 'UNAUTHORIZED' });
  store.verifyToken(sibling, other);
});

test('revocation during upload blocks writes and all subsequent stages, preserving finalized copies', async () => {
  const { deps, projects, shelf } = setup();
  const store = deps.tokenStore = createMemoryUploadTokenStore();
  await assert.rejects(negotiateArchiveImport(deps, input), { code: 'UNAUTHORIZED' });
  const uploadToken = store.issueToken(context);
  const manifest = { ...input, uploadToken };
  await uploadArchiveBlob(deps, { ...blob, uploadToken });
  await finalizeArchiveImport(deps, manifest);
  const next = { ...manifest, sourceProjectId: 'next' };
  await negotiateArchiveImport(deps, next);
  async function* interrupted() {
    yield body;
    store.revokeToken(uploadToken);
  }
  await assert.rejects(uploadArchiveBlob(deps, { ...blob, body: interrupted(), uploadToken }), { code: 'UNAUTHORIZED' });
  await assert.rejects(negotiateArchiveImport(deps, manifest), { code: 'UNAUTHORIZED' });
  await assert.rejects(uploadArchiveBlob(deps, { ...blob, uploadToken }), { code: 'UNAUTHORIZED' });
  await assert.rejects(finalizeArchiveImport(deps, next), { code: 'UNAUTHORIZED' });
  assert.equal(projects.length, 1);
  assert.ok(!projects[0]!.deleted_at);
  assert.equal(shelf.blobs.size, 1);
});

test('archived copies allow owner-only cloud deletion and independent re-import', async () => {
  const { deps, projects, shelf } = setup();
  await uploadArchiveBlob(deps, blob);
  const { project } = await finalizeArchiveImport(deps, { ...input, projectMode: 'archived', visibility: 'workspace' });
  assert.equal(project.project_mode, 'archived');
  assert.equal(project.visibility, 'team');
  const target = { workspaceId: 'ws', projectId: project.project_id };
  const other = { ...deps, authorize: createMockAuthorizeDesign({ ...context, workspaceMemberId: 'another' }) };
  await assert.rejects(deleteImportedCloudProject(other, target), { status: 403 });
  assert.equal((await negotiateArchiveImport(other, input)).status, 'ready_to_finalize');
  await deleteImportedCloudProject(deps, target);
  assert.ok(projects[0]!.deleted_at);
  assert.ok(shelf.blobs.has(sha256));
  await assert.rejects(deleteImportedCloudProject(deps, target), { status: 404 });
  assert.notEqual((await finalizeArchiveImport(deps, input)).project.project_id, project.project_id);
});

test('read-only membership denies all three stages', async () => {
  const { deps } = setup();
  deps.authorize = createMockAuthorizeDesign({ ...context, effectiveWriteAccess: 'read_only' });
  await assert.rejects(negotiateArchiveImport(deps, input), { status: 403 });
  await assert.rejects(uploadArchiveBlob(deps, blob), { status: 403 });
  await assert.rejects(finalizeArchiveImport(deps, input), { status: 403 });
});

test('HTTP roundtrip handles uploads, errors, revocation and cloud-only delete', async t => {
  const { deps } = setup();
  deps.tokenStore = createMemoryUploadTokenStore();
  deps.quotas = { maxFileBytes: 5 };
  const token = await deps.tokenStore.issueToken(context);
  const server = createServer(async (req, res) => {
    if (!await handleArchiveRequest(req, res, deps)) res.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = 'http://127.0.0.1:' + address.port + '/api/workspaces/ws/archives/';
  async function call(route: string, method = 'POST', data?: string, status = 200) {
    const response = await fetch(url + route, {
      method, headers: { 'x-archive-upload-token': token }, ...(data && { body: data }),
    });
    assert.equal(response.status, status);
    return response.json();
  }
  const json = JSON.stringify({ ...input, workspaceId: 'ignored' });
  await call('negotiate', 'POST', '{', 400);
  assert.deepEqual((await call('negotiate', 'POST', json)).missingBlobSha256s, [sha256]);
  assert.deepEqual(await call('finalize', 'POST', json, 409),
    new CloudError('CONFLICT', 'Missing uploaded archive blobs').toJSON());
  await call('blobs/' + sha256, 'PUT', 'hello!', 413);
  assert.equal((await call('blobs/' + sha256, 'PUT', 'hello')).sizeBytes, 5);
  const result = await call('finalize', 'POST', json);
  assert.equal(result.status, 'imported');
  assert.ok((await call('tokens/revoke')).revoked);
  assert.equal((await call('negotiate', 'POST', json, 401)).error.code, 'UNAUTHORIZED');
  await call('projects/' + result.project.project_id, 'DELETE', undefined, 401);
  const deletion = await fetch(url + 'projects/' + result.project.project_id, { method: 'DELETE' });
  assert.equal(deletion.status, 200);
  assert.ok((await deletion.json()).deleted);
});

test('archive policy rejects nested secrets and generated paths without blocking source names', async () => {
  const { deps } = setup();
  for (const name of ['node_modules/react/index.js', '.aws/credentials', '.KUBE/config', '.envrc', '.env_test',
    'id_ecdsa', 'id_dsa.pub', '.DS_Store', '.azure/config', '.gcloud/config', '.git-credentials']) {
    const manifest = { ...input, files: [{ ...file, path: 'dir/' + name }] };
    await assert.rejects(negotiateArchiveImport(deps, manifest), { code: 'INVALID_ARGUMENT' });
    await assert.rejects(finalizeArchiveImport(deps, { ...manifest, projectMode: 'archived' }), { code: 'INVALID_ARGUMENT' });
  }
  await negotiateArchiveImport(deps, { ...input, files: ['src/environment.ts', 'env.ts'].map(path => ({ ...file, path })) });
});

test('only archived projects infer a non-HTML entry and explicit choices always win', async () => {
  const { deps } = setup();
  await uploadArchiveBlob(deps, blob);
  const paths = ['src/Card.tsx', 'assets/logo.svg', 'package.json', 'ReadMe.MD', 'index.html'];
  const files = paths.map(path => ({ ...file, path }));
  for (const [count, expected] of [[2, paths[1]], [3, paths[2]], [4, paths[3]], [5, paths[4]]] as const) {
    const result = await finalizeArchiveImport(deps, { ...input, projectMode: 'archived', files: files.slice(0, count) });
    assert.equal(result.project.entry_path, expected);
  }
  await assert.rejects(finalizeArchiveImport(deps, { ...input, files: files.slice(0, 2) }), { status: 400 });
  const archive = { ...input, sourceProjectId: 'explicit', projectMode: 'archived' as const, files };
  for (const entryPath of ['../bad', 'missing']) {
    await assert.rejects(finalizeArchiveImport(deps, { ...archive, entryPath }), { status: 400 });
  }
  assert.equal((await finalizeArchiveImport(deps, { ...archive, entryPath: 'src/Card.tsx' })).project.entry_path, 'src/Card.tsx');
});

test('optional tickets preserve session imports and reject invalid headers on every stage', async t => {
  const { deps } = setup();
  let now = 0;
  const store = createMemoryUploadTokenStore(() => now);
  deps.tokenStore = store;
  deps.requireUploadToken = false;
  const server = createServer((req, res) => { void handleArchiveRequest(req, res, deps); });
  server.listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  const base = 'http://127.0.0.1:' + address.port + '/api/workspaces/ws/archives/';
  function send(route: string, token?: string) {
    const put = route.startsWith('blobs/');
    return fetch(base + route, {
      method: put ? 'PUT' : 'POST',
      headers: token === undefined ? {} : { 'x-archive-upload-token': token },
      body: put ? body : JSON.stringify(input),
    });
  }
  const expired = store.issueToken(context, 1);
  const wrong = store.issueToken({ ...context, appUserId: 'another' });
  now++;
  for (const token of [undefined, 'invalid', expired, wrong]) {
    const response = await send('tokens/revoke', token);
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error.code, 'UNAUTHORIZED');
  }
  for (const stage of ['negotiate', 'blobs/' + sha256, 'finalize']) {
    assert.equal((await send(stage, 'invalid')).status, 401);
    assert.equal((await send(stage)).status, 200);
  }
});

test('OPEND-7958 archive HTTP routes accept both canonical /api/design/workspaces/:ws/archives/* and legacy /api/workspaces/:ws/archives/*', async t => {
  const { deps } = setup();
  const server = createServer((req, res) => { void handleArchiveRequest(req, res, deps); });
  server.listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');

  const port: number = address.port;
  const prefixes: readonly string[] = ['/api/design/workspaces/ws/archives/', '/api/workspaces/ws/archives/'];
  for (let idx = 0; idx < prefixes.length; idx += 1) {
    const prefix: string = prefixes[idx]!;
    const routeBase: string = `http://127.0.0.1:${port}${prefix}`;
    const payload = { ...input, sourceProjectId: `src-dual-prefix-${idx}` };
    const negRes: Response = await fetch(routeBase + 'negotiate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(negRes.status, 200, `${prefix}negotiate should return 200`);
    const neg = await negRes.json() as { status: string };
    assert.equal(neg.status, idx === 0 ? 'upload_required' : 'ready_to_finalize');

    const putRes = await fetch(routeBase + 'blobs/' + sha256, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/html' },
      body,
    });
    assert.equal(putRes.status, 200, `${prefix}blobs should return 200`);

    const finRes = await fetch(routeBase + 'finalize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(finRes.status, 200, `${prefix}finalize should return 200`);
    const fin = await finRes.json() as { status: string; project: { project_id: string } };
    assert.equal(fin.status, 'imported');

    const delRes = await fetch(routeBase + 'projects/' + encodeURIComponent(fin.project.project_id), {
      method: 'DELETE',
    });
    assert.equal(delRes.status, 200, `${prefix}projects/:id DELETE should return 200`);
  }
});
