import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { computeProjectCapabilities, normalizeVisibility, type DesignAuthContext } from '../src/contracts/auth.js';
import { CloudError } from '../src/contracts/errors.js';
import { listMigrationFiles, legacyBaseline } from '../src/db/migrate.js';
import { createPgDatabase } from '../src/db/types.js';
import { ShelfClient, ShelfError, mapShelfErrorToCloudError } from '../src/shelf/client.js';
import { createMockAuthorizeDesign } from './helpers/fake-auth.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

test('default migrations include design core with external identities and scoped uniqueness', async () => {
  const sql = await readFile(new URL('../migrations/20261201000003_design_core.sql', import.meta.url), 'utf8');
  const commentsSql = await readFile(
    new URL('../migrations/20261201000007_design_comments_preview_and_review.sql', import.meta.url),
    'utf8',
  );
  const files = await listMigrationFiles();
  for (const [index, file] of files.slice(0, 15).entries()) {
    assert.equal(legacyBaseline(files.slice(0, index + 1).map(name => name.slice(10))), file.slice(0, 14));
  }
  assert.deepEqual(files.slice(0, 13), [
    '20261201000001_init.sql', '20261201000002_auth_sessions.sql', '20261201000003_design_core.sql',
    '20261201000004_archive_upload_tokens.sql', '20261201000005_design_project_moves.sql', '20261201000006_pilot_runs.sql',
    '20261201000007_design_comments_preview_and_review.sql',
    '20261201000008_design_mcp_credentials.sql',
    '20261201000009_design_mcp_requests.sql', '20261201000010_design_mcp_usage.sql',
    '20261201000011_design_mcp_quarantine.sql', '20261201000012_design_platform_sessions.sql',
    '20261201000013_design_platform_member_removals.sql',
  ]);
  assert.match(commentsSql, /DROP CONSTRAINT IF EXISTS design_project_comments_status_check/);
  assert.match(commentsSql, /CHECK \(status IN \('open', 'pending_review', 'resolved'\)\)/);
  assert.match(commentsSql, /ADD COLUMN IF NOT EXISTS preview_png BYTEA/);
  assert.match(commentsSql, /CREATE INDEX IF NOT EXISTS design_comments_project_status/);
  assert.doesNotMatch(commentsSql, /UUID|REFERENCES (users|workspaces)/i);
  for (const [table, key] of Object.entries({
    projects: 'project', project_versions: 'version', project_comments: 'comment', publications: 'publication',
  })) assert(sql.includes('CREATE TABLE design_' + table + ' (\n  ' + key + '_id TEXT PRIMARY KEY'));
  assert.doesNotMatch(sql, /UUID|REFERENCES (users|workspaces)/i);
  assert.equal(sql.match(/ON DELETE CASCADE/g)?.length, 3);
  assert.equal(sql.match(/ON DELETE SET NULL/g)?.length, 2);
  assert.match(sql, /WHERE source_archive_key IS NOT NULL AND deleted_at IS NULL/);
  assert.match(sql, /UNIQUE \(project_id, shelf_revision\)/);
  assert.match(sql, /WHERE request_id IS NOT NULL/);
  assert.match(sql, /WHERE status = 'active'/);
});

test('transactions use one connection, commit or roll back, and always release', async () => {
  const calls: string[] = [];
  const db = createPgDatabase({ connect: async () => ({
    query: async (sql: string) => { calls.push(sql); return { rows: [{ id: 1 }], rowCount: 1 }; },
    release: () => calls.push('release'),
  }) } as unknown as Pool);
  assert.equal(await db.withTransaction(async tx => (await tx.query('SELECT')).rowCount), 1);
  await assert.rejects(db.withTransaction(async () => { throw new Error('failed'); }), /failed/);
  assert.deepEqual(calls, ['BEGIN', 'SELECT', 'COMMIT', 'release', 'BEGIN', 'ROLLBACK', 'release']);
});

test('cloud error envelope excludes stack and transport fields', () => {
  const error = new CloudError('UNAUTHORIZED', 'Login required');
  assert.equal(error.status, 401);
  assert.deepEqual(JSON.parse(JSON.stringify(error)), {
    error: { code: 'UNAUTHORIZED', message: 'Login required', retryable: false, applied: false },
  });
  assert.equal(new CloudError('QUOTA_EXCEEDED', '').status, 429);
  assert.equal(new CloudError('PUBLICATION_STOPPED', '').status, 410);
  assert.equal(new CloudError('FORBIDDEN', '').status, 403);
  for (const [status, code, expected] of [
    [400, 'invalid_path', 'INVALID_ARGUMENT'], [400, 'invalid_request', 'INVALID_ARGUMENT'],
    [413, 'too_large', 'PAYLOAD_TOO_LARGE'], [404, 'not_found', 'NOT_FOUND'],
    [503, 'unavailable', 'SHELF_UNAVAILABLE'],
  ] as const) {
    const mapped = mapShelfErrorToCloudError(new ShelfError(status, code, ''));
    assert.equal(mapped.status, status);
    assert.equal(mapped.code, expected);
  }
  for (const cause of [new TypeError('network'), new DOMException('timeout', 'TimeoutError')]) {
    const mapped = mapShelfErrorToCloudError(cause);
    assert.equal(mapped.status, 503);
    assert.equal(mapped.retryable, true);
  }
});

const owner: DesignAuthContext = {
  workspaceId: 'source', workspaceMemberId: 'm1', appUserId: 'u1', role: 'member',
  workspaceType: 'team', effectiveWriteAccess: 'writable', membershipVersion: null,
};
const project = { ownerMemberId: 'm1', visibility: normalizeVisibility('workspace') };
const member = { ...owner, workspaceMemberId: 'm2' };

test('team viewers, archived projects and emergency stop permissions', async () => {
  assert.equal(project.visibility, 'team');
  assert.deepEqual(computeProjectCapabilities(member, project), {
    canWrite: false, canRestoreVersion: false, canPublish: false, canManageProject: false,
    canExport: true, canComment: true, canFork: true, canStopShare: false,
  });
  assert.deepEqual(computeProjectCapabilities(owner, { ...project, projectMode: 'archived' }), {
    canWrite: false, canRestoreVersion: false, canPublish: false, canManageProject: true,
    canExport: true, canComment: false, canFork: false, canStopShare: true,
  });
  const stop = { operation: 'share.stop', workspaceId: 'source', project } as const;
  for (const ctx of [owner, { ...member, role: 'admin' as const }, { ...member, role: 'owner' as const }]) {
    const frozen = createMockAuthorizeDesign({ ...ctx, effectiveWriteAccess: 'read_only' });
    await frozen(stop);
    await frozen({ ...stop, operation: 'project.export' });
    for (const operation of ['project.write', 'project.comment', 'project.publish'] as const) {
      await assert.rejects(frozen({ ...stop, operation }), { code: 'FORBIDDEN' });
    }
    await assert.rejects(createMockAuthorizeDesign({ ...ctx, effectiveWriteAccess: 'unknown' })(stop));
  }
  await assert.rejects(createMockAuthorizeDesign(member)(stop));
  await assert.rejects(createMockAuthorizeDesign(member)({
    ...stop, operation: 'project.read', project: { ...project, visibility: 'private' },
  }));
});

test('comment management and dual workspace fork/move authorization', async () => {
  const target = { ...member, workspaceId: 'target', workspaceMemberId: 'm3' };
  const request = { operation: 'comment.manage', workspaceId: 'source', project, commentAuthorMemberId: 'm2' } as const;
  await createMockAuthorizeDesign(owner)(request);
  await createMockAuthorizeDesign(member)(request);
  await assert.rejects(createMockAuthorizeDesign(member)({ ...request, commentAuthorMemberId: 'other' }));
  for (const operation of ['project.fork', 'project.move'] as const) {
    const transfer = { ...request, operation, targetWorkspaceId: 'target' };
    await assert.rejects(createMockAuthorizeDesign(owner)(transfer));
    for (const bad of [{ ...target, effectiveWriteAccess: 'read_only' as const }, { ...target, appUserId: 'u2' }]) {
      await assert.rejects(createMockAuthorizeDesign([owner, bad])(transfer));
    }
    const grant = await createMockAuthorizeDesign([owner, target])(transfer);
    assert.equal(grant.billingScope.workspaceId, 'target');
    assert.equal(grant.context.workspaceId, 'source');
    assert.equal(grant.targetContext, target);
    const authorize = createMockAuthorizeDesign([member, target]);
    if (operation === 'project.move') await assert.rejects(authorize(transfer));
    else await authorize(transfer);
  }
});

const create = { requestId: 'init', title: 'Design' };
const file = { path: 'a.txt', data: 'hello', contentType: 'text/plain' };
const sha256 = createHash('sha256').update(file.data).digest('hex');

test('Shelf validates inputs before making network calls', async () => {
  const shelf = new ShelfClient({ baseUrl: 'http://invalid', fetch: async () => assert.fail('unexpected fetch') });
  for (const value of ['', '.', '..', 'a\\b', 'a\0b', '/a', 'a//b', 'a/../b']) {
    await assert.rejects(shelf.createProject({ ...create, scopePath: value }), ShelfError);
    await assert.rejects(shelf.statFile({ projectId: 'p', path: value }), ShelfError);
    await assert.rejects(shelf.listFiles({ projectId: value }), ShelfError);
  }
  await assert.rejects(shelf.headBlob({ sha256: 'bad' }), ShelfError);
  await assert.rejects(shelf.createProject({ ...create, wireFiles: [{ path: 'x', dataBase64: '', blobSha256: sha256 }] }));
});

test('HTTP Shelf wire format, CAS, streaming and error translation', { timeout: 5000 }, async t => {
  const calls: { route: string; headers: IncomingHttpHeaders; body: string }[] = [];
  let finish = () => {};
  let uploaded = false;
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const url = new URL(req.url!, 'http://localhost');
    const route = req.method + ' ' + url.pathname;
    calls.push({ route, headers: req.headers, body });
    const json = (status: number, data: object) => res.writeHead(status).end(JSON.stringify(data));
    if (req.method === 'HEAD') return res.writeHead(uploaded ? 200 : 404).end();
    if (req.method === 'PUT') {
      uploaded = true;
      return res.writeHead(204).end();
    }
    if (req.headers['idempotency-key'] === 'locked') {
      return json(423, { error: { code: 'locked', details: { retryAfterMs: 200 } } });
    }
    if (req.headers['idempotency-key'] === 'stale') {
      return json(409, { code: 'revision_conflict', headRevision: '2' });
    }
    if (req.method === 'POST') return json(200, { projectId: 'p', revision: url.pathname.endsWith('commits') ? '2' : '1' });
    if (url.pathname.endsWith('/metadata')) return json(404, { error: 'not_found' });
    if (url.pathname.endsWith('/files')) return json(200, { files: [], revision: url.searchParams.get('revision') });
    res.setHeader('X-Shelf-Revision', '2');
    res.setHeader('ETag', '"tag"');
    if (req.headers['if-none-match']) return res.writeHead(304).end();
    finish = () => { res.end('lo'); };
    res.writeHead(206, { 'Content-Type': 'text/plain', 'Content-Length': '5' });
    res.write('hel');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert(address && typeof address !== 'string');
  const shelf = new ShelfClient({ baseUrl: 'http://127.0.0.1:' + address.port, token: 'secret', inlineThresholdBytes: 4 });
  const { projectId } = await shelf.createProject({ ...create, files: [file] });
  assert(await shelf.headBlob({ sha256 }));
  assert.deepEqual(calls.map(c => c.route), [
    'HEAD /v1/blobs/' + sha256, 'PUT /v1/blobs/' + sha256, 'POST /v1/projects', 'HEAD /v1/blobs/' + sha256,
  ]);
  assert.equal(calls[1]!.body, 'hello');
  assert.equal(calls[1]!.headers['x-content-sha256'], sha256);
  assert.equal(calls[2]!.headers['idempotency-key'], 'init');
  assert.deepEqual(JSON.parse(calls[2]!.body), {
    title: create.title, files: [{ path: file.path, blobSha256: sha256, contentType: file.contentType }],
  });
  const commit = { projectId, requestId: 'edit', baseRevision: '1', deletes: ['old'],
    puts: [{ path: 'new', data: 'a' }], wirePuts: [{ path: 'copy', blobSha256: sha256 }] };
  assert.equal((await shelf.commit(commit)).revision, '2');
  assert.equal(calls[4]!.route, 'POST /v1/projects/p/commits');
  assert.equal(calls[4]!.headers['idempotency-key'], 'edit');
  assert.deepEqual(JSON.parse(calls[4]!.body), {
    baseRevision: '1', deletes: ['old'], puts: [{ path: 'new', dataBase64: 'YQ==' }, ...commit.wirePuts],
  });
  const read = { projectId, path: file.path };
  const result = await shelf.readFileStream({ ...read, range: 'bytes=0-4' });
  assert.equal(result.status, 'ok');
  assert.equal(result.sizeBytes, 5);
  assert.equal(result.revision, '2');
  assert.equal(calls[5]!.headers.range, 'bytes=0-4');
  const reader = result.stream.getReader();
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'hel');
  finish();
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'lo');
  assert.equal((await shelf.readFileStream({ ...read, ifNoneMatch: result.etag })).status, 'not_modified');
  assert.equal((await shelf.listFiles({ projectId, revision: '1' })).revision, '1');
  assert.equal(await shelf.statFile(read), null);
  await assert.rejects(shelf.statFile({ ...read, revision: '1' }), error => {
    const mapped = mapShelfErrorToCloudError(error, { historicalRevision: true });
    return mapped.status === 410 && mapped.code === 'REVISION_GC_PURGED' && !mapped.retryable;
  });
  for (const [requestId, status, code, details] of [
    ['locked', 423, 'PROJECT_BUSY', { retryAfterMs: 200 }],
    ['stale', 409, 'REVISION_CONFLICT', { headRevision: '2' }],
  ] as const) {
    await assert.rejects(shelf.commit({ ...commit, requestId }), error => {
      const mapped = mapShelfErrorToCloudError(error);
      assert.deepEqual(mapped.toJSON().error.details, details);
      return mapped.status === status && mapped.code === code && mapped.retryable === (status === 423) && !mapped.applied;
    });
  }
  assert(calls.every(c => c.headers.authorization === 'Bearer secret'));
});

test('CAS snapshots survive retries, failed writes and GC across forks', async () => {
  const shelf = createMemoryShelf();
  const initial = { ...create, files: [file] };
  const first = await shelf.createProject(initial);
  assert.deepEqual(await shelf.createProject(initial), first);
  const { projectId } = first;
  const read = { projectId, path: file.path };
  assert.equal((await shelf.statFile(read))?.blobSha256, sha256);
  const wireFiles = [{ path: 'copy', blobSha256: sha256 }];
  const fork = await shelf.createProject({ ...create, requestId: 'fork', wireFiles });
  const commit = { projectId, requestId: 'update', baseRevision: '1', deletes: [file.path],
    puts: [{ path: 'new', data: 'changed' }] };
  shelf.lockProject(projectId, 123);
  await assert.rejects(shelf.commit(commit), { status: 423, details: { retryAfterMs: 123 } });
  shelf.unlockProject(projectId);
  await assert.rejects(shelf.commit({ ...commit, wirePuts: [{ path: 'bad', blobSha256: '0'.repeat(64) }] }));
  assert.equal(shelf.blobs.size, 1);
  assert.equal((await shelf.commit(commit)).revision, '2');
  assert.equal((await shelf.commit(commit)).revision, '2');
  await assert.rejects(shelf.commit({ ...commit, requestId: 'stale' }), {
    status: 409, code: 'revision_conflict', details: { headRevision: '2' },
  });
  assert.equal(await shelf.statFile(read), null);
  assert.equal(new TextDecoder().decode(await shelf.readFileBytes({ ...read, revision: '1' })), 'hello');
  shelf.purgeRevision(projectId, '1');
  await assert.rejects(shelf.listFiles({ projectId, revision: '1' }), { status: 404 });
  assert(await shelf.headBlob({ sha256 }));
  const copy = await shelf.readFileStream({ projectId: fork.projectId, path: 'copy', range: 'bytes=1-3' });
  assert.equal(copy.status, 'ok');
  assert.equal(await new Response(copy.stream).text(), 'ell');
  await shelf.commit({ projectId: fork.projectId, requestId: 'update', baseRevision: '1', deletes: ['copy'] });
  shelf.purgeRevision(fork.projectId, '1');
  assert.equal(await shelf.headBlob({ sha256 }), false);
  await assert.rejects(shelf.commit({ projectId, requestId: 'lost', baseRevision: '2', wirePuts: wireFiles }), { status: 404 });
});

test('retains the last 100 revisions and paginates recursive lists', async () => {
  const shelf = createMemoryShelf();
  const { projectId } = await shelf.createProject({ ...create, files: [file, { ...file, path: 'dir/b' }] });
  const page = await shelf.listFiles({ projectId, limit: 1 });
  assert(page.nextCursor);
  const next = await shelf.listFiles({ projectId, cursor: page.nextCursor });
  assert.equal(next.files[0]?.path, 'dir/b');
  assert.equal((await shelf.listFiles({ projectId, recursive: false })).files.length, 1);
  for (let i = 1; i <= 100; i++) {
    await shelf.commit({ projectId, requestId: String(i), baseRevision: String(i), puts: [file] });
  }
  await assert.rejects(shelf.listFiles({ projectId, revision: '1' }), { status: 404 });
  assert.equal((await shelf.listFiles({ projectId, revision: '2' })).files.length, 2);
});

test('large batches upload identical content only once', async () => {
  let uploads = 0;
  const shelf = new ShelfClient({ baseUrl: 'http://batch.invalid', fetch: async (_, init) => {
    if (init?.method === 'HEAD') return new Response(null, { status: uploads ? 200 : 404 });
    if (init?.method === 'PUT') {
      uploads++;
      return new Response(null);
    }
    const { files } = JSON.parse(String(init?.body));
    assert.equal(files.length, 5);
    for (const entry of files) assert(entry.blobSha256 && !entry.dataBase64);
    return Response.json({ projectId: 'p', revision: '1' });
  } });
  const data = new Uint8Array(1024 ** 2);
  await shelf.createProject({ ...create, files: Array.from({ length: 5 }, (_, i) => ({ path: String(i), data })) });
  assert.equal(uploads, 1);
});

test('ShelfClient retries transient 502/503/504 errors on idempotent GET/HEAD reads without retrying POST writes (OPEND-8139)', async () => {
  let getAttempts = 0;
  let postAttempts = 0;
  const shelf = new ShelfClient({
    baseUrl: 'http://retry.invalid',
    fetch: async (_, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET') {
        getAttempts += 1;
        if (getAttempts < 3) return Response.json({ error: 'temporary' }, { status: 503 });
        return Response.json({ revision: '2', files: [{ path: 'index.html', blobSha256: 'a'.repeat(64), sizeBytes: 12 }] });
      }
      postAttempts += 1;
      return Response.json({ error: 'temporary' }, { status: 503 });
    },
  });
  const listed = await shelf.listFiles({ projectId: 'p1', revision: '2' });
  assert.equal(getAttempts, 3);
  assert.equal(listed.files.length, 1);

  await assert.rejects(
    shelf.createProject({ ...create, files: [] }),
    (err: unknown) => err instanceof ShelfError && err.status === 503,
  );
  assert.equal(postAttempts, 1, 'non-idempotent POST must not retry on 503');
});
