import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { createProjectAccess } from '../src/auth/project-access.js';
import { bindDesignTool } from '../src/auth/tools.js';
import { ExternalMcpError } from '../src/contracts/external-mcp.js';
import type { DesignAuthContext } from '../src/contracts/auth.js';
import type { DesignVersionRecord, Queryable, QueryResultRow, TransactionalDb } from '../src/db/types.js';
import type { ShelfOptions } from '../src/shelf/client.js';
import { recordAgentChange, restoreVersion, saveSnapshot } from '../src/write/index.js';
import { handleWriteRequest } from '../src/write/http.js';
import { createMcpRequests } from '../src/write/mcp-requests.js';
import { createSqlitePgDb } from './helpers/design-db.js';
import { createMockAuthorizeDesign } from './helpers/fake-auth.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

const project = { workspaceId: 'workspace', projectId: 'design' };
const first = { ...project, requestId: 'save', expectedRevision: 1 };
const actor: DesignAuthContext = {
  appUserId: 'user', workspaceId: project.workspaceId, workspaceMemberId: 'member',
  workspaceType: 'team', role: 'member', effectiveWriteAccess: 'writable', membershipVersion: '1',
};

function database(shelfProjectId: string) {
  const state = {
    project: {
      project_id: project.projectId, workspace_id: project.workspaceId, owner_member_id: actor.workspaceMemberId,
      project_mode: 'editable', visibility: 'private', shelf_project_id: shelfProjectId,
      head_revision: '1', current_version_id: null as string | null, updated_at: new Date(0),
    },
    versions: [] as DesignVersionRecord[],
    comments: ['open', 'resolved', 'open'],
  };
  const sql: string[] = [];
  let failUpdate = false;
  function connection(data: typeof state): Queryable {
    let locked = false;
    return {
      async query<R extends QueryResultRow>(text: string, values: readonly unknown[] = []) {
        const statement = text.trim().replace(/\s+/g, ' ');
        sql.push(statement);
        const row = data.project;
        let rows: unknown[];
        if (statement.includes('AS open_comment_count')) {
          assert.match(statement, /COUNT\(\*\) FROM design_project_versions WHERE project_id = \$1/);
          assert.match(statement, /COUNT\(\*\) FROM design_project_comments WHERE project_id = \$1 AND status = 'open'/);
          rows = [{
            ...row, version_count: String(data.versions.length),
            open_comment_count: String(data.comments.filter(s => s === 'open').length),
          }];
        } else if (statement.includes('FROM design_projects WHERE')) {
          assert.match(statement, /WHERE project_id = \$1 AND deleted_at IS NULL/);
          locked = statement.endsWith('FOR UPDATE');
          if (locked) assert.notEqual(data, state);
          rows = row.project_id === values[0] ? [{ ...row }] : [];
        } else {
          assert.ok(locked, 'version operations require a transactional project lock');
          if (statement.startsWith('SELECT * FROM design_mcp_requests WHERE project_id=$1 AND state NOT IN')) {
            assert.ok(statement.endsWith('FOR UPDATE'));
            assert.deepEqual(values, [row.project_id]);
            rows = [];
          } else if (statement.startsWith('SELECT 1 FROM design_mcp_requests WHERE project_id=$1 AND (request_id=$2')) {
            assert.equal(values[0], row.project_id);
            assert.equal(values.length, 3);
            rows = [];
          } else if (statement.startsWith('SELECT * FROM design_project_versions')) {
            const key = /WHERE project_id = \$1 AND (request_id|version_id|shelf_revision) = \$2$/
              .exec(statement)?.[1] as keyof DesignVersionRecord;
            assert.ok(key);
            rows = data.versions.filter(v => v.project_id === values[0] && v[key] === values[1]);
          } else if (statement.startsWith('INSERT INTO design_project_versions')) {
            const columns = statement.split('(')[1]!.split(')')[0]!.split(',').map(c => c.trim());
            const version = Object.fromEntries(columns.map((key, i) => [key, values[i]])) as unknown as DesignVersionRecord;
            version.files_manifest = JSON.parse(String(version.files_manifest));
            version.created_at = new Date();
            assert.equal(version.project_id, row.project_id);
            assert.ok(!data.versions.some(v => v.request_id === version.request_id ||
              v.shelf_revision === version.shelf_revision || v.version_id === version.version_id));
            data.versions.push(version);
            rows = [version];
          } else {
            assert.match(statement, /^UPDATE design_projects SET head_revision = \$2, current_version_id = \$3, updated_at = NOW\(\) WHERE project_id = \$1$/);
            assert.equal(values[0], row.project_id);
            if (failUpdate) {
              failUpdate = false;
              throw new Error('update failed');
            }
            row.head_revision = String(values[1]);
            row.current_version_id = String(values[2]);
            row.updated_at = new Date();
            rows = [];
          }
        }
        return { rows: rows as R[], rowCount: rows.length };
      },
    };
  }
  const db: TransactionalDb = {
    ...connection(state),
    async withTransaction(fn) {
      const pending = structuredClone(state);
      const result = await fn(connection(pending));
      Object.assign(state, pending);
      return result;
    },
  };
  return { db, state, sql, failNextUpdate() { failUpdate = true; } };
}

async function fixture() {
  const shelf = createMemoryShelf();
  const { projectId } = await shelf.createProject({
    requestId: 'init', title: 'Test', scopePath: 'team/project', files: [{ path: 'old', data: 'old' }],
  });
  // Observe the fixture's actual fetch transport, including any blob or stream requests.
  const options: ShelfOptions = Reflect.get(shelf, 'options');
  const transport = options.fetch!;
  const calls: Request[] = [];
  options.fetch = async (input, init) => {
    calls.push(new Request(input, init));
    return transport(input, init);
  };
  const store = database(projectId);
  const deps = { shelf, db: store.db, authorize: createMockAuthorizeDesign(actor) };
  async function route(path: string, body?: object) {
    return handleWriteRequest(deps, new Request('https://test/api/design/projects/design/' + path,
      body ? { method: 'POST', body: JSON.stringify({ workspaceId: project.workspaceId, ...body }) } : {}));
  }
  return { ...store, deps, shelf, projectId, calls, route };
}

test('visual snapshot combines UTF-8, staged image, CAS import and delete in one commit and replays locally', async () => {
  const { shelf, calls, state, route } = await fixture();
  const body = Buffer.from('library');
  const blobSha256 = createHash('sha256').update(body).digest('hex');
  await shelf.uploadBlob({ sha256: blobSha256, body });
  calls.length = 0;
  const input = {
    ...first, source: 'visual', label: 'Design', summary: 'Images',
    puts: [{ path: 'index.html', content: '你好' },
      { path: 'nested/image.png', content: 'AP8=', encoding: 'base64', contentType: 'image/png' }],
    blobRefs: [{ path: 'asset.jpg', blobSha256, contentType: 'image/jpeg' }], deletes: ['old'],
  };
  const response = await route('snapshot', input);
  assert.equal(response.status, 200);
  const saved = await response.json();
  assert.equal(saved.revision, '2');
  assert.equal(saved.idempotentReplay, false);
  assert.equal(state.project.current_version_id, saved.versionId);
  assert.equal(state.versions[0]!.source, 'visual');
  assert.equal(state.versions[0]!.summary, 'Images');
  assert.deepEqual(state.versions[0]!.files_manifest.map(f => f.path), ['asset.jpg', 'index.html', 'nested/image.png']);
  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.headers.get('Idempotency-Key'), 'save');
  assert.deepEqual(await calls[0]!.json(), {
    baseRevision: '1', deletes: ['old'], puts: [
      { path: 'index.html', dataBase64: Buffer.from('你好').toString('base64') },
      { path: 'nested/image.png', dataBase64: 'AP8=', contentType: 'image/png' }, ...input.blobRefs,
    ],
  });
  calls.length = 0;
  assert.deepEqual(await (await route('snapshot', input)).json(), { ...saved, idempotentReplay: true, applied: true });
  assert.equal(calls.length, 0);
  assert.equal(state.versions.length, 1);
});

test('reports PG and Shelf conflicts and preserves mount lock retry metadata', async () => {
  const { shelf, projectId, state, route, calls } = await fixture();
  const stale = await route('snapshot', { ...first, expectedRevision: '0' });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).error.details.headRevision, '1');
  assert.equal(calls.length, 0);
  shelf.lockProject(projectId, 350);
  const busy = await route('snapshot', first);
  assert.equal(busy.status, 423);
  assert.deepEqual((await busy.json()).error, {
    code: 'PROJECT_BUSY', message: 'Project is locked', retryable: true, applied: false, details: { retryAfterMs: 350 },
  });
  shelf.unlockProject(projectId);
  await shelf.commit({ projectId, requestId: 'mount', baseRevision: '1' });
  const conflict = await route('snapshot', first);
  assert.equal(conflict.status, 409);
  const { error } = await conflict.json();
  assert.equal(error.code, 'REVISION_CONFLICT');
  assert.equal(error.details.headRevision, '2');
  assert.equal(state.versions.length, 0);
});

test('restore appends a new version using only CAS references and deletes head-only files', async () => {
  const { deps, calls, state, route } = await fixture();
  const target = await saveSnapshot(deps, { ...first, puts: [{ path: 'a', content: 'original' }] });
  await saveSnapshot(deps, { ...first, requestId: 'edit', expectedRevision: 2,
    deletes: ['old'], puts: [{ path: 'b', content: 'new' }, { path: 'a', content: 'changed' }] });
  calls.length = 0;
  const path = 'versions/' + target.versionId + '/restore';
  const input = { requestId: 'restore', expectedRevision: '3', label: 'Recovered' };
  const restored = await (await route(path, input)).json();
  assert.equal(restored.revision, '4');
  assert.equal(state.project.head_revision, '4');
  assert.equal(state.project.current_version_id, restored.versionId);
  assert.notEqual(restored.versionId, target.versionId);
  assert.equal(state.versions.length, 3);
  assert.equal(restored.version.source, 'restore');
  assert.equal(restored.version.restored_from_version_id, target.versionId);
  assert.deepEqual(restored.version.files_manifest, target.version.files_manifest);
  assert.deepEqual(calls.map(c => new URL(c.url).pathname.split('/').pop()), ['files', 'files', 'commits']);
  assert.deepEqual(await calls[2]!.json(), {
    baseRevision: '3', deletes: ['b'], puts: target.version.files_manifest.map(({ path, blobSha256 }) => ({ path, blobSha256 })),
  });
  calls.length = 0;
  assert.equal((await (await route(path, input)).json()).idempotentReplay, true);
  assert.equal(calls.length, 0);
});

test('missing PG version, evicted blob and collected revision return distinct HTTP errors', async () => {
  const { deps, shelf, projectId, route, state } = await fixture();
  const input = { requestId: 'restore' };
  const missing = await route('versions/unknown/restore', input);
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error.code, 'VERSION_NOT_FOUND');
  const target = await saveSnapshot(deps, { ...first, puts: [{ path: 'unique', content: 'unique' }] });
  await saveSnapshot(deps, { ...first, requestId: 'edit', expectedRevision: 2, deletes: ['unique'] });
  shelf.blobs.delete(target.version.files_manifest.find(f => f.path === 'unique')!.blobSha256);
  for (const removeRevision of [false, true]) {
    if (removeRevision) shelf.purgeRevision(projectId, '2');
    const response = await route('versions/' + target.versionId + '/restore', input);
    assert.equal(response.status, 410);
    assert.equal((await response.json()).error.code, 'REVISION_GC_PURGED');
    assert.equal(state.project.head_revision, '3');
    assert.equal(state.versions.length, 2);
  }
});

test('Pilot backfills once by revision or request, rejects regressions and checks access on replay', async () => {
  const { deps, shelf, projectId, route, calls, state } = await fixture();
  await shelf.commit({ projectId, requestId: 'mount', baseRevision: '1', puts: [{ path: 'pilot', data: 'turn' }] });
  calls.length = 0;
  const input = { ...project, requestId: 'turn', shelfRevision: '2', summary: 'Pilot turn' };
  const saved = await (await route('agent-changes', input)).json();
  assert.equal(saved.version.source, 'agent');
  assert.equal(saved.version.created_by_member_id, actor.workspaceMemberId);
  assert.equal(saved.version.created_by_app_user_id, actor.appUserId);
  assert.equal(saved.version.summary, 'Pilot turn');
  assert.equal(saved.version.files_manifest.length, 2);
  assert.equal(state.project.current_version_id, saved.versionId);
  assert.equal(state.project.head_revision, '2');
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.method, 'GET');
  calls.length = 0;
  for (const retry of [{ ...input, requestId: 'retry' }, { ...input, shelfRevision: '3' }]) {
    const replay = await recordAgentChange(deps, retry);
    assert.equal(replay.idempotentReplay, true);
    assert.equal(replay.versionId, saved.versionId);
  }
  await assert.rejects(recordAgentChange(deps, { ...input, requestId: 'late', shelfRevision: '1' }),
    { code: 'REVISION_CONFLICT', details: { headRevision: '2' } });
  deps.authorize = createMockAuthorizeDesign([]);
  await assert.rejects(recordAgentChange(deps, input), { code: 'WORKSPACE_FORBIDDEN' });
  assert.equal(state.versions.length, 1);
  assert.equal(calls.length, 0);
});

test('loss of access during Shelf lookup blocks publication under the project lock', async () => {
  const { deps, shelf, projectId, state, calls, sql } = await fixture();
  const { revision } = await shelf.commit({ projectId, requestId: 'mount', baseRevision: '1' });
  calls.length = 0;
  const authorize = deps.authorize;
  deps.authorize = async request => {
    if (!calls.length) return authorize(request);
    assert.ok(request.db);
    assert.equal(request.expectedMemberId, actor.workspaceMemberId);
    return createMockAuthorizeDesign([])(request);
  };
  await assert.rejects(recordAgentChange(deps, { ...project, requestId: 'turn', shelfRevision: revision }),
    { code: 'WORKSPACE_FORBIDDEN' });
  assert.equal(calls.length, 1);
  assert.equal(state.project.head_revision, '1');
  assert.equal(state.versions.length, 0);
  assert.ok(!sql.some(statement => statement.startsWith('INSERT INTO design_project_versions')));
});

test('polling authorizes a single scalar PG query without Shelf traffic or manifest reads', async () => {
  const { deps, calls, sql, state, route } = await fixture();
  const saved = await saveSnapshot(deps, first);
  calls.length = sql.length = 0;
  const path = 'state?workspaceId=workspace';
  const response = await route(path);
  assert.equal(response.status, 200);
  const { capabilities, ...rest } = await response.json();
  assert.equal(capabilities.canWrite, true);
  assert.deepEqual(rest, {
    projectId: 'design', headRevision: '2', currentVersionId: saved.versionId,
    updatedAt: state.project.updated_at.toISOString(), versionCount: 1, openCommentCount: 2,
  });
  assert.equal(sql.length, 1);
  assert.doesNotMatch(sql[0]!, /files_manifest|SELECT \*|FOR UPDATE/i);
  deps.authorize = createMockAuthorizeDesign({ ...actor, workspaceMemberId: 'other' });
  assert.equal((await route(path)).status, 403);
  state.project.visibility = 'team';
  assert.equal((await (await route(path)).json()).capabilities.canWrite, false);
  assert.equal(calls.length, 0);
});

test('rechecks ownership, workspace and archive status under the lock', async () => {
  for (const [patch, code] of [
    [{ owner_member_id: 'other' }, 'FORBIDDEN'],
    [{ project_mode: 'archived' }, 'FORBIDDEN'],
    [{ workspace_id: 'moved' }, 'PROJECT_NOT_FOUND'],
  ] as const) {
    const { deps, calls, state } = await fixture();
    const authorize = deps.authorize;
    deps.authorize = async request => {
      assert.equal(request.operation, 'project.restoreVersion');
      const grant = await authorize(request);
      Object.assign(state.project, patch);
      return grant;
    };
    await assert.rejects(restoreVersion(deps, { ...first, targetVersionId: 'v' }), { code });
    assert.equal(calls.length, 0);
  }
});

test('PG rollback leaves no partial row and retry recovers the same Shelf commit', async () => {
  const { deps, state, failNextUpdate } = await fixture();
  failNextUpdate();
  await assert.rejects(saveSnapshot(deps, first), /update failed/);
  assert.equal(state.versions.length, 0);
  assert.equal(state.project.head_revision, '1');
  assert.equal((await saveSnapshot(deps, first)).revision, '2');
  assert.equal(state.versions.length, 1);
});

test('snapshot captures all pages and restore removes paths on later pages', async () => {
  const { deps, shelf, projectId } = await fixture();
  const target = await saveSnapshot(deps, first);
  const large = await saveSnapshot(deps, {
    ...first, requestId: 'many', expectedRevision: '2',
    puts: Array.from({ length: 1001 }, (_, i) => ({ path: 'z/' + i, content: 'x' })),
  });
  assert.equal(large.version.files_manifest.length, 1002);
  await restoreVersion(deps, { ...project, targetVersionId: target.versionId, requestId: 'restore' });
  assert.deepEqual((await shelf.listFiles({ projectId })).files, target.version.files_manifest);
});

test('invalid snapshot payloads never reach Shelf', async () => {
  const { route, calls } = await fixture();
  for (const patch of [
    { expectedRevision: undefined }, { source: 'agent' }, { requestId: '' },
    { puts: [{ path: 'image', content: '!!', encoding: 'base64' }] },
    { puts: [{ path: 'index', content: 'text', encoding: 'hex' }] },
    { blobRefs: [{ path: 'asset', dataBase64: 'AP8=' }] },
  ]) {
    assert.equal((await route('snapshot', { ...first, ...patch })).status, 400);
  }
  assert.equal(calls.length, 0);
});

test('an orphaned Shelf replay cannot rewind an intervening Pilot backfill', async () => {
  const { deps, shelf, projectId, state, failNextUpdate } = await fixture();
  const target = await saveSnapshot(deps, first);
  const restore = { ...project, targetVersionId: target.versionId, requestId: 'restore' };
  failNextUpdate();
  await assert.rejects(restoreVersion(deps, restore), /update failed/);
  await shelf.commit({ projectId, requestId: 'mount', baseRevision: '3' });
  const turn = await recordAgentChange(deps, { ...project, requestId: 'turn', shelfRevision: '4' });
  await assert.rejects(restoreVersion(deps, restore), {
    code: 'REVISION_CONFLICT', details: { headRevision: '4' },
  });
  assert.equal(state.project.current_version_id, turn.versionId);
  assert.equal(state.project.head_revision, '4');
  assert.equal(state.versions.length, 2);
});

test('entry transport waits for authorization and accepts the Shelf CommitResult without another POST', async () => {
  const { projectId, shelf, calls } = await fixture();
  const entry = { projectId, requestId: 'guarded', baseRevision: '1', path: 'index.html', content: 'edited' };
  const denied = new Error('denied');
  await assert.rejects(shelf.commitEntry({ ...entry, beforePost: async () => { throw denied; } }), denied);
  assert.equal(calls.length, 0);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let prepared = false;
  const sending = shelf.commitEntry({ ...entry, beforePost: async () => { prepared = true; await gate; } });
  assert.equal(prepared, true);
  assert.equal(calls.length, 0);
  release();
  // The wire response contains revision and files. The project is bound by the request URL.
  assert.deepEqual(await sending, { projectId, revision: '2' });
  assert.equal(calls.length, 1);
  assert.equal((await shelf.commit({ projectId, requestId: entry.requestId, baseRevision: '1',
    puts: [{ path: entry.path, data: entry.content }] })).projectId, projectId);
});

test('ordinary browser snapshots still propagate a database lock timeout unchanged', async () => {
  const { deps, route, calls } = await fixture();
  const timeout = Object.assign(new Error('lock timeout'), { code: '55P03' });
  deps.db.withTransaction = async () => { throw timeout; };
  await assert.rejects(route('snapshot', first), error => error === timeout);
  assert.equal(calls.length, 0);
});

test('all ordinary writers lock and recheck before the MCP fence and any receipt lookup', async t => {
  const { deps, route, projectId, shelf, calls } = await fixture();
  const db = createSqlitePgDb(t);
  deps.db = db;
  await db.query(`INSERT INTO design_projects
    (project_id,workspace_id,owner_app_user_id,owner_member_id,visibility,title,shelf_project_id,shelf_scope_path,head_revision)
    VALUES ('design','workspace','user','member','private','Test',$1,'scope',1)`, [projectId]);
  const saved = await route('snapshot', first);
  assert.equal(saved.status, 200);
  const { versionId } = await saved.json();
  const { revision } = await shelf.commit({ projectId, requestId: 'pilot', baseRevision: '2' });
  const receipt = { ...project, requestId: 'pilot', shelfRevision: revision };
  assert.equal((await route('agent-changes', receipt)).status, 200);
  calls.length = 0;

  const events: string[] = [];
  const query = db.query;
  db.query = <R extends QueryResultRow>(sql: string, values?: readonly unknown[]) => {
    if (sql.includes('FROM design_projects') && sql.endsWith('FOR UPDATE')) events.push('project-lock');
    if (sql.includes('FROM design_mcp_requests') && sql.endsWith('FOR UPDATE')) events.push('guard');
    if (sql.includes('FROM design_project_versions')) events.push('receipt');
    return query<R>(sql, values);
  };
  const authorize = deps.authorize;
  deps.authorize = async request => {
    const grant = await authorize(request);
    if (request.db) { assert.equal(request.db, db); events.push('recheck'); }
    return grant;
  };
  const binding = { ...project, appUserId: 'user', workspaceMemberId: 'member', authUserId: 'sub',
    credentialId: 'origin', credentialRevision: '1', credentialKind: 'mcp', source: 'mcp',
    tool: 'edit', action: 'project.write' } as const;
  const edit = bindDesignTool({
    async resolveCredential() { return { ...binding, allows: () => true, allowsTool: () => true }; },
    authority: { async membership() { return actor; }, async preflight() { assert.fail('unexpected billing'); } },
    resources: createProjectAccess(db),
    transactionResources(tx) {
      assert.equal(tx, db);
      events.push('recheck');
      return createProjectAccess(tx);
    },
  }, binding);
  const writers = {
    manual: (requestId: string) => route('snapshot', { ...first, requestId }),
    visual: (requestId: string) => route('snapshot', { ...first, requestId, source: 'visual' }),
    restore: (requestId: string) => route('versions/' + versionId + '/restore', { requestId }),
    agent: (requestId: string) => route('agent-changes', { ...receipt, requestId }),
    writeback: (requestId: string) => edit.writeback(deps, { ...receipt, requestId }),
  };
  // Until D1 lands the frozen guard is a no-op. With migration 0009, observe its real locking query.
  const hasStore = existsSync(new URL('../migrations/20261201000009_design_mcp_requests.sql', import.meta.url));
  const beforeReceipt = ['project-lock', 'recheck', ...(hasStore ? ['guard'] : [])];
  for (const [name, write] of Object.entries(writers)) {
    events.length = 0;
    const result = await write('pilot');
    assert.equal((result instanceof Response ? await result.json() : result).idempotentReplay, true, name);
    assert.deepEqual(events, [...beforeReceipt, 'receipt'], name);
  }
  assert.equal(calls.length, 0);
  if (!hasStore) return;
  const requests = createMcpRequests(db);
  const claim = await requests.claim({ ...binding, tool: 'design_write_entry' }, {
    requestId: 'd911f2c3-2eda-4a70-849d-e77a0d05d0e2', expectedRevision: revision, path: 'index.html', content: 'edit',
  });
  assert.ok(claim.state === 'acquired');
  for (const code of ['PROJECT_BUSY', 'RECONCILIATION_REQUIRED'] as const) {
    if (code === 'RECONCILIATION_REQUIRED') await requests.fail(claim.lease, { outcome: 'unknown', code });
    for (const [name, write] of Object.entries(writers)) {
      for (const requestId of ['pilot', 'another']) {
        events.length = 0;
        if (write === writers.writeback) {
          await assert.rejects(write(requestId), err => err instanceof ExternalMcpError && err.failure.error.code === code);
        } else {
          const response = await write(requestId);
          assert.ok(response instanceof Response);
          assert.equal(response.status, code === 'PROJECT_BUSY' ? 423 : 409);
          assert.equal((await response.json()).error.code, code);
        }
        assert.deepEqual(events, beforeReceipt, name);
      }
    }
  }
  assert.equal(calls.length, 0);
  assert.equal((await db.query('SELECT * FROM design_project_versions')).rowCount, 2);
});
