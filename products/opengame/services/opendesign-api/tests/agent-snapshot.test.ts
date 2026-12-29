import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { Pool, type QueryResultRow } from 'pg';
import { test, type TestContext } from 'node:test';
import type { DesignMcpWriteInput } from '@open-design/contracts';
import { DesignAccessError } from '../src/auth/design-authorize.js';
import { createMcpCredentials, type McpManagerContext } from '../src/auth/mcp-credentials.js';
import { createProjectAccess } from '../src/auth/project-access.js';
import { bindDesignTool } from '../src/auth/tools.js';
import { CloudError } from '../src/contracts/errors.js';
import { ExternalMcpError } from '../src/contracts/external-mcp.js';
import { migrate } from '../src/db/migrate.js';
import { createPgDatabase, type DesignVersionRecord, type Queryable, type TransactionalDb } from '../src/db/types.js';
import { ShelfClient } from '../src/shelf/client.js';
import { commitSnapshot, type AgentSnapshotDeps } from '../src/write/agent-snapshot.js';
import { createMcpRequests, type McpFailureEvidence, type McpRequestLease, type McpWriteBinding } from '../src/write/mcp-requests.js';
import { createSqlitePgDb } from './helpers/design-db.js';

const binding: McpWriteBinding = {
  credentialKind: 'mcp', credentialId: 'origin', credentialRevision: 'r1',
  source: 'mcp', tool: 'design_write_entry', action: 'project.write',
  authUserId: 'user', appUserId: 'actor', workspaceId: 'team', workspaceMemberId: 'member', projectId: 'project-10',
};
const input = {
  requestId: 'd911f2c3-2eda-4a70-849d-e77a0d05d0e2', expectedRevision: '17',
  path: 'index.html', content: '<p>chain-10</p>',
};
const key = 'mcp-v1-' + ['bd9a5b438caca3f2', '432134504aff1884', '86c6c6d13c139354', '1545b669f99084cb'].join('');
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const pending = (error: unknown) => error instanceof ExternalMcpError &&
  error.failure.error.code === 'RECONCILIATION_REQUIRED' && !error.failure.error.retryable;

function sqlite(t: TestContext) {
  const db = createSqlitePgDb(t);
  const query = db.query;
  db.query = (sql, params) => sql.startsWith('SET LOCAL lock_timeout')
    ? Promise.resolve({ rows: [], rowCount: null }) : query(sql, params);
  return db;
}

async function fixture(t: TestContext, original = input, db: TransactionalDb = sqlite(t)) {
  await db.query(`INSERT INTO design_projects
    (project_id,workspace_id,owner_app_user_id,owner_member_id,visibility,title,shelf_project_id,
      shelf_scope_path,entry_path,head_revision,current_version_id)
    VALUES ('project-10','team','actor','member','private','Title','physical','scope',$1,17,'v17')`, [original.path]);
  await db.query(`INSERT INTO design_project_versions
    (version_id,project_id,shelf_revision,source,created_by_app_user_id,created_by_member_id,files_manifest)
    VALUES ('v17','project-10',17,'manual','actor','member',$1)`,
  [JSON.stringify([{ path: original.path, sizeBytes: 3, blobSha256: sha('old') }])]);
  const lease: McpRequestLease = {
    binding, requestId: original.requestId, expectedRevision: '17', generation: '1', key,
    expiresAt: new Date(Date.now() + 60000),
    payloadSha256: sha(JSON.stringify([binding.tool, '17', original.path, original.content])),
  };
  const events: string[] = [];
  const failures: McpFailureEvidence[] = [];
  const state = {
    revoked: false, member: 'member', revision: 'r1', access: 'writable' as 'writable' | 'read_only' | 'unknown',
    shelfHead: '17', posts: 0, recovery: false, inTx: false, busy: false, lost: false, conflict: '',
    receipt: { projectId: 'physical', revision: '18' } as unknown, secondPage: '18',
    entry: { path: original.path, sizeBytes: Buffer.byteLength(original.content), blobSha256: sha(original.content) },
    beforePost: async () => {}, afterPost: async () => {},
  };
  const shelf = new ShelfClient({
    baseUrl: 'https://shelf.invalid', inlineThresholdBytes: 1,
    async fetch(url, init) {
      const request = new Request(url, init);
      const route = new URL(request.url);
      if (request.method === 'POST') {
        events.push('post');
        state.posts++;
        assert.equal(route.pathname, '/v1/projects/physical/commits');
        assert.equal(request.headers.get('Idempotency-Key'), key);
        assert.equal(request.redirect, 'error');
        assert.deepEqual(await request.json(), {
          baseRevision: '17', puts: [{ path: original.path, dataBase64: Buffer.from(original.content).toString('base64') }],
        });
        if (state.busy) return Response.json({ error: { code: 'locked', retryAfterMs: 123 } }, { status: 423 });
        if (state.conflict) return Response.json({ error: { code: state.conflict } }, { status: 409 });
        state.shelfHead = '18';
        await state.afterPost();
        if (state.lost) throw new Error('private upstream response');
        return Response.json(state.receipt);
      }
      assert.equal(request.method, 'GET');
      assert.equal(route.pathname, '/v1/projects/physical/files');
      assert.equal(route.searchParams.get('revision'), '18');
      assert.equal(route.searchParams.get('recursive'), 'true');
      events.push('page');
      return Response.json(route.searchParams.get('cursor') === 'next'
        ? { revision: state.secondPage, files: [state.entry] }
        : { revision: '18', files: [{ ...state.entry, path: 'other.md' }], nextCursor: 'next' });
    },
  });
  let connection: Queryable | undefined;
  const checkTx = (tx: Queryable) => {
    assert.ok(state.inTx);
    assert.equal(tx, connection);
  };
  const deps: AgentSnapshotDeps = {
    db: {
      query: db.query,
      async withTransaction(fn) {
        state.inTx = true;
        try { return await db.withTransaction(tx => { connection = tx; return fn(tx); }); }
        finally { state.inTx = false; }
      },
    },
    shelf: {
      listFiles: args => shelf.listFiles(args),
      commitEntry: args => shelf.commitEntry({ ...args, async beforePost() {
        events.push('prepared');
        await state.beforePost();
        await args.beforePost();
      } }),
    },
    credentials: {
      async resolveCredential(id, workspace, kind) {
        assert.deepEqual([id, workspace, kind], ['origin', 'team', 'mcp']);
        events.push('resolve');
        return state.revoked ? null : {
          ...binding, credentialRevision: state.revision,
          allows: req => 'projectId' in req && req.projectId === binding.projectId,
          allowsTool: (source, name) => source === 'mcp' && name === binding.tool,
        };
      },
      async lockForPublication(tx, actor) {
        checkTx(tx);
        assert.deepEqual(actor, binding);
        events.push('pat');
      },
    },
    bindTool: (actor, resolveCredential) => bindDesignTool({
      resolveCredential, resources: createProjectAccess(db),
      transactionResources(tx) { checkTx(tx); events.push('tx-resource'); return createProjectAccess(tx); },
      authority: {
        async membership() {
          events.push('amr');
          return { workspaceId: 'team', workspaceType: 'team', role: 'member', appUserId: 'actor',
            workspaceMemberId: state.member, membershipVersion: null, effectiveWriteAccess: state.access };
        },
        async preflight() { assert.fail('unexpected billing'); },
      },
    }, actor),
    requests: {
      async claim(actor, args) {
        assert.ok(!state.inTx);
        assert.deepEqual(actor, binding);
        assert.deepEqual(args, original);
        events.push('claim');
        return { state: state.recovery ? 'recovering' : 'acquired', lease };
      },
      async assertWritable(tx, id, holder) {
        checkTx(tx);
        assert.equal(id, binding.projectId);
        assert.equal(holder, lease);
        events.push('writable');
      },
      async assertHeld(tx, holder) {
        checkTx(tx);
        assert.equal(holder, lease);
        events.push('held');
      },
      async complete(tx, holder, result) {
        checkTx(tx);
        assert.equal(holder, lease);
        assert.deepEqual(await head(tx), { head_revision: '18', current_version_id: result.versionId });
        events.push('complete');
      },
      async fail(holder, evidence) {
        assert.ok(!state.inTx);
        assert.equal(holder, lease);
        failures.push(evidence);
      },
    },
    async recordSuccess(tx, actor, result) {
      checkTx(tx);
      assert.deepEqual(actor, binding);
      assert.deepEqual(result, { projectId: 'project-10', requestId: input.requestId, versionId: result.versionId,
        revision: '18', idempotentReplay: false });
      events.push('success');
    },
  };
  async function head(tx: Queryable = db) {
    return (await tx.query('SELECT head_revision,current_version_id FROM design_projects')).rows[0];
  }
  const versions = async () => (await db.query<DesignVersionRecord>(
    'SELECT * FROM design_project_versions ORDER BY shelf_revision')).rows;
  return { db, deps, events, state, failures, lease, head, versions, run: () => commitSnapshot(deps, binding, original) };
}

test('one guarded inline entry, one agent version and one success in the original workspace', async t => {
  for (const [path, content] of [['index.html', input.content], ['docs/Read.MARKDOWN', '  e\u0301\r\n'],
    ['page.HTM', '界'.repeat(87381) + '!'], ['read.md', ' ']] as const) {
    const original = { ...input, path, content };
    const f = await fixture(t, original);
    const args = { ...original };
    const actor = { ...binding };
    const promise = commitSnapshot(f.deps, actor, args);
    args.content = 'changed';
    Object.assign(actor, { workspaceId: 'other' });
    const result = await promise;
    assert.deepEqual(result, { projectId: binding.projectId, requestId: input.requestId,
      revision: '18', versionId: result.versionId, idempotentReplay: false });
    const rows = await f.versions();
    assert.equal(rows.length, 2);
    const row = rows[1]!;
    assert.deepEqual([row.version_id, row.source, row.request_id, row.created_by_app_user_id, row.created_by_member_id],
      [result.versionId, 'agent', key, 'actor', 'member']);
    assert.deepEqual(row.files_manifest, [{ ...f.state.entry, path: 'other.md' }, f.state.entry]);
    assert.equal(f.state.shelfHead, '18');
    assert.deepEqual(f.events.filter(e => !['resolve', 'amr', 'tx-resource', 'held'].includes(e)),
      ['claim', 'writable', 'prepared', 'post', 'page', 'page', 'pat', 'complete', 'success']);
    assert.ok(f.events.indexOf('amr') < f.events.indexOf('claim'));
    for (const [start, end] of [['claim', 'prepared'], ['prepared', 'post'], ['post', 'pat']] as const) {
      const slice = f.events.slice(f.events.indexOf(start), f.events.indexOf(end));
      for (const event of ['held', 'resolve', 'amr', 'tx-resource']) assert.ok(slice.includes(event), event);
    }
  }
});

test('invalid wire arguments and non-write bindings never reach claim or Shelf', async t => {
  const f = await fixture(t);
  for (const patch of [
    ...['projectId', 'source', 'credentialId', 'workspaceId', 'deletes', 'blobRefs', 'shelfRevision'].map(k => ({ [k]: 'x' })),
    { requestId: 'x' }, { requestId: input.requestId.toUpperCase() }, { requestId: input.requestId.replace('-4', '-3') },
    ...[17, '-1', '017', '9223372036854775808', '1.0'].map(expectedRevision => ({ expectedRevision })),
    ...['', '\0', 'x\ud800', '\udc00'].map(content => ({ content })),
    ...['a.js', 'a/../b.md', 'a/./b.md', 'a//b.md', '/a.md', 'a\\b.md', 'hi\n.md', 'a\u0085.md',
      'https://a.md', 'file:a.md', 'C:/a.md', 'x\ud800.md'].map(path => ({ path })),
  ]) {
    await assert.rejects(commitSnapshot(f.deps, binding, { ...input, ...patch } as DesignMcpWriteInput),
      { code: 'INVALID_ARGUMENT' });
  }
  await assert.rejects(commitSnapshot(f.deps, binding, { ...input, content: '界'.repeat(87381) + '!!' }),
    { code: 'PAYLOAD_TOO_LARGE' });
  for (const bad of [{ source: 'builtin' }, { credentialKind: 'session' }, { action: 'project.read' }, { tool: 'edit' }]) {
    await assert.rejects(commitSnapshot(f.deps, { ...binding, ...bad } as McpWriteBinding, input),
      { code: 'INSUFFICIENT_SCOPE' });
  }
  assert.equal(f.events.includes('claim'), false);
  assert.equal(f.state.posts, 0);
});

test('locked project, current version, manifest and next revision must agree before dispatch', async t => {
  for (const [sql, code] of [
    ["UPDATE design_projects SET entry_path='other.md'", 'INVALID_ARGUMENT'],
    ["UPDATE design_project_versions SET files_manifest='[]'", 'NOT_FOUND'],
    ['UPDATE design_projects SET current_version_id=NULL', 'VERSION_NOT_FOUND'],
    ['UPDATE design_projects SET head_revision=18', 'REVISION_CONFLICT'],
    ["UPDATE design_projects SET owner_app_user_id='other'", 'FORBIDDEN'],
  ] as const) {
    const f = await fixture(t);
    const claim = f.deps.requests.claim;
    f.deps.requests.claim = async (...args) => { const c = await claim(...args); await f.db.query(sql); return c; };
    await assert.rejects(f.run(), { code });
    assert.deepEqual(f.failures, [{ outcome: 'not_applied', code }]);
    assert.equal(f.state.posts, 0);
  }
});

test('transactional access rechecks detect a moved, archived or deleted project after locking', async t => {
  for (const [sql, code] of [
    ["UPDATE design_projects SET workspace_id='other'", 'PROJECT_NOT_FOUND'],
    ["UPDATE design_projects SET project_mode='archived'", 'FORBIDDEN'],
    ['UPDATE design_projects SET deleted_at=NOW()', 'PROJECT_NOT_FOUND'],
  ] as const) {
    const f = await fixture(t);
    const transaction = f.deps.db.withTransaction;
    let changed = false;
    f.deps.db.withTransaction = fn => transaction(async tx => {
      const query = tx.query;
      tx.query = async <R extends QueryResultRow>(text: string, params?: readonly unknown[]) => {
        const result = await query<R>(text, params);
        if (text.includes('FROM design_projects') && text.endsWith('FOR UPDATE')) {
          await query(sql);
          changed = true;
        }
        return result;
      };
      try { return await fn(tx); } finally { tx.query = query; }
    });
    await assert.rejects(f.run(), { code });
    assert.ok(changed && f.events.includes('tx-resource'));
    assert.deepEqual(f.failures, [{ outcome: 'not_applied', code }]);
    assert.equal(f.state.posts, 0);
  }
});

test('a lagging current version or exhausted bigint cannot dispatch', async t => {
  const f = await fixture(t);
  await f.db.query('UPDATE design_project_versions SET shelf_revision=16');
  await assert.rejects(f.run(), pending);
  assert.equal(f.state.posts, 0);
  const max = await fixture(t, { ...input, expectedRevision: '9223372036854775807' });
  await assert.rejects(max.run(), { code: 'REVISION_CONFLICT', message: 'Revision exhausted' });
  assert.equal(max.state.posts, 0);
});

test('a second beforePost checkpoint cannot authorize another dispatch', async t => {
  const f = await fixture(t);
  f.deps.shelf.commitEntry = async ({ beforePost }) => {
    await beforePost();
    await beforePost();
    return { projectId: 'physical', revision: '18' };
  };
  await assert.rejects(f.run(), pending);
  assert.equal((await f.versions()).length, 1);
  assert.equal(f.failures[0]?.outcome, 'unknown');
});

test('only an explicit Shelf revision_conflict proves a 409 was not applied', async t => {
  const f = await fixture(t);
  f.state.conflict = 'revision_conflict';
  await assert.rejects(f.run(), { code: 'REVISION_CONFLICT' });
  assert.deepEqual(f.failures, [{ outcome: 'not_applied', code: 'REVISION_CONFLICT' }]);
  f.state.conflict = 'conflict';
  await assert.rejects(f.run(), pending);
  assert.equal(f.failures[1]?.outcome, 'unknown');
  assert.equal(f.state.posts, 2);
});

test('only D1 may replay a receipt and access must still hold after claim', async t => {
  const f = await fixture(t);
  const result = { projectId: binding.projectId, requestId: input.requestId, versionId: 'v18',
    revision: '18', idempotentReplay: true } as const;
  await f.db.query('UPDATE design_projects SET head_revision=23');
  f.deps.requests.claim = async () => ({ state: 'completed', result });
  assert.deepEqual(await f.run(), result);
  f.deps.requests.claim = async () => { f.state.revoked = true; return { state: 'completed', result }; };
  await assert.rejects(f.run(), { code: 'UNAUTHORIZED' });
  f.deps.requests.claim = async () => assert.fail('revoked before lookup');
  await assert.rejects(f.run(), { code: 'UNAUTHORIZED' });
  assert.equal(f.state.posts, 0);
  assert.deepEqual(f.failures, []);
});

test('unexpected registered request or successor cannot take ordinary append shortcuts', async t => {
  for (const [column, value] of [['request_id', key], ['shelf_revision', '18']] as const) {
    const f = await fixture(t);
    await f.db.query(`UPDATE design_project_versions SET ${column}=$1`, [value]);
    await assert.rejects(f.run(), pending);
    assert.equal(f.state.posts, 0);
    assert.equal(f.failures[0]?.outcome, 'unknown');
  }
});

test('dispatch checks live credentials, original membership, write access and generation after preparation', async t => {
  for (const [change, code] of [
    [{ revoked: true }, 'UNAUTHORIZED'], [{ revision: 'r2' }, 'UNAUTHORIZED'],
    [{ member: 'rejoined' }, 'WORKSPACE_FORBIDDEN'], [{ access: 'read_only' }, 'FORBIDDEN'],
    [{ access: 'unknown' }, 'AUTH_UNAVAILABLE'],
  ] as const) {
    const f = await fixture(t);
    f.state.beforePost = async () => { Object.assign(f.state, change); };
    await assert.rejects(f.run(), { code });
    assert.deepEqual(f.failures, [{ code, outcome: 'not_applied' }]);
    assert.equal(f.state.posts, 0);
    assert.equal(f.state.shelfHead, '17');
  }
  const f = await fixture(t);
  f.state.beforePost = async () => {
    f.deps.requests.assertHeld = async () => { throw new CloudError('PROJECT_BUSY', 'Lost lease'); };
  };
  await assert.rejects(f.run(), { code: 'PROJECT_BUSY' });
  assert.equal(f.state.posts, 0);
});

test('a stale recovering generation keeps the original retry delay when fail ignores its lease', async t => {
  for (const busy of [
    new ExternalMcpError({ error: { code: 'PROJECT_BUSY', message: 'Busy', retryable: true, retryAfterMs: 321 } }),
    new CloudError('PROJECT_BUSY', 'Busy', { details: { retryAfterMs: 123 } }),
  ]) {
    const f = await fixture(t);
    f.state.recovery = true;
    f.deps.requests.assertHeld = async () => { throw busy; };
    let ignored = false;
    f.deps.requests.fail = async (lease, evidence) => {
      assert.equal(lease.generation, '1');
      assert.deepEqual(evidence, { code: 'PROJECT_BUSY', outcome: 'unknown' });
      ignored = true; // The store already has a newer generation.
    };
    await assert.rejects(f.run(), error => error === busy);
    assert.ok(ignored);
    assert.equal(f.state.posts, 0);
  }
});

test('a failure-store timeout or a busy manifest after dispatch still requires reconciliation', async t => {
  const f = await fixture(t);
  f.deps.requests.assertHeld = async () => { throw new CloudError('PROJECT_BUSY', 'Busy'); };
  f.deps.requests.fail = async () => { throw Object.assign(new Error(), { code: '55P03' }); };
  await assert.rejects(f.run(), pending);
  assert.equal(f.state.posts, 0);
  const posted = await fixture(t);
  posted.deps.shelf.listFiles = async () => { throw new CloudError('PROJECT_BUSY', 'Busy'); };
  await assert.rejects(posted.run(), pending);
  assert.deepEqual(posted.failures, [{ code: 'PROJECT_BUSY', outcome: 'unknown' }]);
  assert.equal(posted.state.posts, 1);
});

test('a failed recovery never clears the preceding unknown attempt', async t => {
  const f = await fixture(t);
  f.state.recovery = true;
  f.state.beforePost = async () => { f.state.revoked = true; };
  await assert.rejects(f.run());
  assert.equal(f.state.posts, 0);
  assert.equal(f.failures[0]?.outcome, 'unknown');
});

test('confirmed busy preserves retry delay, lost POST response fences the project without leaking errors', async t => {
  const f = await fixture(t);
  f.state.busy = true;
  await assert.rejects(f.run(), { code: 'PROJECT_BUSY', details: { retryAfterMs: 123 } });
  assert.deepEqual(f.failures, [{ outcome: 'not_applied', code: 'PROJECT_BUSY' }]);
  f.state.busy = false;
  f.state.lost = true;
  await assert.rejects(f.run(), pending);
  assert.equal(f.state.posts, 2);
  assert.equal(f.state.shelfHead, '18');
  assert.equal(f.failures[1]?.outcome, 'unknown');
  assert.doesNotMatch(JSON.stringify(f.failures), /private|chain-10/);
});

test('missing, foreign, malformed or non-successor receipts are ambiguous', async t => {
  for (const receipt of [{ revision: '18' }, { projectId: 'other', revision: '18' },
    ...['17', '19', '018', 18, null].map(revision => ({ projectId: 'physical', revision }))]) {
    const f = await fixture(t);
    f.state.receipt = receipt;
    await assert.rejects(f.run(), pending);
    assert.equal(f.failures[0]?.outcome, 'unknown');
    assert.equal((await f.versions()).length, 1);
    assert.equal(f.state.posts, 1);
  }
});

test('later page drift, wrong entry bytes or missing path cannot publish a Shelf receipt', async t => {
  for (const change of [{ secondPage: '19' }, { entry: { blobSha256: sha('other') } },
    { entry: { sizeBytes: 42 } }, { entry: { path: 'absent.md' } }]) {
    const f = await fixture(t);
    if (change.entry) Object.assign(f.state.entry, change.entry);
    else f.state.secondPage = change.secondPage!;
    await assert.rejects(f.run(), pending);
    assert.equal(f.failures[0]?.outcome, 'unknown');
    assert.equal((await f.versions()).length, 1);
    assert.equal(f.state.posts, 1);
  }
});

test('post-dispatch revocation, generation loss or publication failure rolls back and reports the physical write', async t => {
  for (const fault of ['membership', 'pat', 'generation', 'complete', 'usage', 'fail']) {
    const f = await fixture(t);
    f.state.afterPost = async () => {
      if (fault === 'membership') f.state.member = 'rejoined';
      if (fault === 'pat') f.deps.credentials.lockForPublication = async () => {
        throw new DesignAccessError('UNAUTHORIZED', 'Expired');
      };
      if (fault === 'generation') f.deps.requests.assertHeld = async () => { throw new Error('Lost generation'); };
      if (fault === 'complete') f.deps.requests.complete = async () => { throw new Error('Lost generation'); };
      if (fault === 'usage' || fault === 'fail') f.deps.recordSuccess = async () => { throw new Error('Usage'); };
      if (fault === 'fail') f.deps.requests.fail = async () => { throw new Error('Storage'); };
    };
    await assert.rejects(f.run(), pending);
    assert.deepEqual(await f.head(), { head_revision: '17', current_version_id: 'v17' });
    assert.equal((await f.versions()).length, 1);
    assert.equal(f.state.shelfHead, '18');
    if (fault !== 'fail') assert.deepEqual(f.failures, [{ outcome: 'committed', shelfRevision: '18',
      code: fault === 'membership' ? 'WORKSPACE_FORBIDDEN' : fault === 'pat' ? 'UNAUTHORIZED' : 'SERVICE_UNAVAILABLE' }]);
    assert.equal(f.events.includes('success'), false);
  }
});

async function postgres(t: TestContext) {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  const schema = 'entry_' + randomUUID().replaceAll('-', '');
  const admin = new Pool({ connectionString: url.href });
  await admin.query('CREATE SCHEMA ' + schema);
  url.searchParams.set('options', '-c search_path=' + schema);
  const pool = new Pool({ connectionString: url.href });
  t.after(async () => {
    await pool.end();
    try { await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
    finally { await admin.end(); }
  });
  const client = await pool.connect();
  try { await migrate(client); } finally { client.release(); }
  return pool;
}

test('PostgreSQL 55P03 before dispatch is retryable PROJECT_BUSY for an external snapshot',
  { skip: !process.env.TEST_DATABASE_URL }, async t => {
    const pool = await postgres(t);
    const f = await fixture(t, input, createPgDatabase(pool));
    const blocker = await pool.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT * FROM design_projects FOR UPDATE');
      await assert.rejects(f.run(), { code: 'PROJECT_BUSY', status: 423, retryable: true, details: { retryAfterMs: 1000 } });
      assert.deepEqual(f.failures, [{ code: 'PROJECT_BUSY', outcome: 'not_applied' }]);
      assert.equal(f.state.posts, 0);
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
    }
  });

test('PostgreSQL holds the project, request and PAT through registration, then honors revocation',
  { skip: !process.env.TEST_DATABASE_URL }, async t => {
    const pool = await postgres(t);
    await pool.query(`CREATE TABLE holder (live boolean);
      CREATE TABLE pat (live boolean);
      INSERT INTO holder VALUES (true);
      INSERT INTO pat VALUES (true)`);
    const f = await fixture(t, input, createPgDatabase(pool));
    const blocker = await pool.connect();
    const transaction = f.deps.db.withTransaction;
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT * FROM design_projects FOR UPDATE');
      f.deps.db.withTransaction = fn => transaction(tx => {
        const query = tx.query;
        tx.query = async <R extends QueryResultRow>(sql: string, params?: readonly unknown[]) => {
          const reading = query<R>(sql, params);
          if (sql.includes('FROM design_projects') && sql.endsWith('FOR UPDATE')) {
            f.state.revoked = true;
            await blocker.query('COMMIT');
          }
          return reading;
        };
        return fn(tx);
      });
      await assert.rejects(f.run(), { code: 'UNAUTHORIZED' });
      assert.equal(f.state.posts, 0);
      assert.deepEqual(f.failures, [{ code: 'UNAUTHORIZED', outcome: 'not_applied' }]);
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
      f.deps.db.withTransaction = transaction;
    }
    f.state.revoked = false;
    const locked = async (table: string) => {
      await assert.rejects(pool.query('SELECT * FROM ' + table + ' FOR UPDATE NOWAIT'), { code: '55P03' });
    };
    f.deps.requests.assertWritable = async tx => {
      await locked('design_projects');
      await tx.query('SELECT * FROM holder FOR UPDATE');
    };
    f.deps.credentials.lockForPublication = async tx => {
      await locked('holder');
      await tx.query('SELECT * FROM pat FOR UPDATE');
    };
    f.deps.recordSuccess = async () => {
      await locked('pat');
      await locked('design_projects');
      assert.deepEqual(await f.head(), { head_revision: '17', current_version_id: 'v17' });
    };
    const result = await f.run();
    await pool.query('UPDATE pat SET live=false');
    f.state.revoked = true;
    await assert.rejects(f.run(), { code: 'UNAUTHORIZED' });
    assert.deepEqual(await f.head(), { head_revision: '18', current_version_id: result.versionId });
    assert.equal((await f.versions()).length, 2);
    assert.equal(f.state.posts, 1);
  });

// The frozen base ships throwing stubs until both stores land.
const hasRequests = existsSync(new URL('../migrations/20261201000009_design_mcp_requests.sql', import.meta.url));
const hasCredentials = existsSync(new URL('../migrations/20261201000008_design_mcp_credentials.sql', import.meta.url));

test('a delayed recovery that times out behind the next generation cannot release its real D1 fence',
  { skip: !process.env.TEST_DATABASE_URL || !hasRequests }, async t => {
    const pool = await postgres(t);
    const f = await fixture(t, input, createPgDatabase(pool));
    const requests = createMcpRequests(f.db);
    const takeover = async () => {
      // Simulate a trusted reconciler attesting to the previous generation's receipt.
      await pool.query(`UPDATE design_mcp_requests SET expires_at=clock_timestamp(),
        verified_generation=generation, verified_head=18, verified_key=request_key,
        verified_payload=payload_sha256, replay_until=clock_timestamp() + interval '2 minutes'`);
      const claim = await requests.claim(binding, input);
      assert.ok(claim.state === 'recovering');
      return claim;
    };
    await requests.claim(binding, input);
    const old = await takeover();
    const current = await takeover();
    assert.equal(current.lease.generation, '3');
    const blocker = await pool.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT * FROM design_projects FOR UPDATE');
      f.deps.requests = {
        ...requests,
        claim: async () => old,
        async fail(lease, evidence) {
          await blocker.query('ROLLBACK');
          await requests.fail(lease, evidence);
          f.failures.push(evidence);
        },
      };
      await assert.rejects(f.run(), { code: 'PROJECT_BUSY', status: 423, retryable: true });
      assert.deepEqual(f.failures, [{ outcome: 'unknown', code: 'PROJECT_BUSY' }]);
      await requests.assertHeld(f.db, current.lease);
      assert.equal(f.state.posts, 0);
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
    }
  });

test('PostgreSQL locks project then real request then PAT, while revocation only locks the PAT',
  { skip: !process.env.TEST_DATABASE_URL || !hasRequests || !hasCredentials }, async t => {
    const pool = await postgres(t);
    const f = await fixture(t, input, createPgDatabase(pool));
    const manager: McpManagerContext = {
      workspaceId: 'team',
      async browser(workspaceId: string) {
        return {
          authUserId: 'user', appUserId: 'actor', email: '', name: null, image: null, workspaces: [],
          workspace: { workspaceId, workspaceName: 'Team', workspaceType: 'team', role: 'member',
            lifecycleState: 'active', workspaceMemberId: 'member', effectiveWriteAccess: 'writable' },
        };
      },
    };
    const credentials = createMcpCredentials({
      db: f.db, resources: createProjectAccess(f.db),
      authority: {
        async membership() {
          return { workspaceId: 'team', workspaceType: 'team', role: 'member', appUserId: 'actor',
            workspaceMemberId: 'member', membershipVersion: null, effectiveWriteAccess: 'writable' };
        },
        async preflight() { assert.fail('unexpected billing'); },
      },
    });
    const { bearer } = await credentials.create(manager, {
      projectId: binding.projectId, scopes: ['project.read', 'project.write'],
    });
    const actor = { ...binding, ...await credentials.authenticate(bearer) };
    const requests = createMcpRequests(f.db);
    const locks = async (...expected: string[]) => {
      for (const table of ['design_projects', 'design_mcp_requests', 'design_mcp_credentials']) {
        const probe = pool.query('SELECT 1 FROM ' + table + ' FOR UPDATE NOWAIT');
        if (expected.includes(table)) await assert.rejects(probe, { code: '55P03' });
        else assert.equal((await probe).rowCount, 1);
      }
    };
    const order: string[] = [];
    f.deps.requests = {
      ...requests,
      async assertWritable(tx, id, lease) {
        await locks('design_projects');
        await requests.assertWritable(tx, id, lease);
        await locks('design_projects', 'design_mcp_requests');
        order.push('writable');
      },
      async assertHeld(tx, lease) {
        await requests.assertHeld(tx, lease);
        await locks('design_projects', 'design_mcp_requests');
        order.push('held');
      },
    };
    f.deps.credentials = {
      resolveCredential: credentials.resolveCredential,
      async lockForPublication(tx, writer) {
        await locks('design_projects', 'design_mcp_requests');
        await credentials.lockForPublication(tx, writer);
        order.push('pat');
      },
    };
    f.deps.recordSuccess = async () => {
      await locks('design_projects', 'design_mcp_requests', 'design_mcp_credentials');
      order.push('registered');
    };
    const result = await commitSnapshot(f.deps, actor, input);
    assert.deepEqual(order, ['writable', 'held', 'held', 'held', 'held', 'pat', 'registered']);
    assert.deepEqual(await f.head(), { head_revision: '18', current_version_id: result.versionId });
    assert.equal((await pool.query('SELECT state FROM design_mcp_requests')).rows[0].state, 'completed');
    await locks();

    const transaction = f.db.withTransaction;
    f.db.withTransaction = fn => transaction(async tx => {
      const value = await fn(tx);
      await locks('design_mcp_credentials');
      order.push('revoke');
      return value;
    });
    await credentials.revoke(manager, { projectId: actor.projectId, credentialId: actor.credentialId });
    assert.equal(order.at(-1), 'revoke');
    await assert.rejects(commitSnapshot(f.deps, actor, input), { code: 'UNAUTHORIZED' });
    assert.equal(f.state.posts, 1);
  });

test('after COMMIT response loss, fail sees the registered version and a completed retry never posts again', async t => {
  const f = await fixture(t);
  const transaction = f.deps.db.withTransaction;
  f.deps.db.withTransaction = async fn => {
    await transaction(fn);
    throw new Error('COMMIT response lost');
  };
  let completed = false;
  f.deps.requests.fail = async () => {
    assert.equal(f.state.inTx, false);
    completed = (await f.versions()).length === 2;
  };
  await assert.rejects(f.run(), pending);
  assert.ok(completed);
  const { current_version_id: versionId } = (await f.head())!;
  f.deps.requests.claim = async () => ({ state: 'completed', result: {
    requestId: input.requestId, projectId: binding.projectId, versionId, revision: '18', idempotentReplay: true,
  } });
  assert.equal((await f.run()).versionId, versionId);
  assert.equal(f.state.posts, 1);
  assert.equal(f.events.filter(e => e === 'success').length, 1);
});

test('a deferred authority decision cannot outlive the credential or request generation', async t => {
  for (const fault of ['expired', 'generation']) {
    const f = await fixture(t);
    const check = f.deps.requests.assertHeld;
    const resolve = f.deps.credentials.resolveCredential;
    let reads = 0;
    f.deps.credentials.resolveCredential = async (...args) => {
      if (f.events.includes('prepared') && ++reads === 2 && fault === 'expired') return null;
      return resolve(...args);
    };
    f.deps.requests.assertHeld = async (...args) => {
      if (reads && fault === 'generation') throw new CloudError('PROJECT_BUSY', 'Lease expired');
      await check(...args);
    };
    await assert.rejects(f.run(), { code: fault === 'expired' ? 'UNAUTHORIZED' : 'PROJECT_BUSY' });
    assert.equal(f.state.posts, 0);
  }
});

test('missing publication, manifest, failure or usage hooks abort before claim and dispatch', async t => {
  for (const name of ['lockForPublication', 'listFiles', 'fail', 'complete', 'recordSuccess']) {
    const f = await fixture(t);
    for (const target of [f.deps, f.deps.credentials, f.deps.shelf, f.deps.requests]) Reflect.deleteProperty(target, name);
    await assert.rejects(f.run(), { code: 'SERVICE_UNAVAILABLE' });
    assert.equal(f.events.includes('claim'), false);
    assert.equal(f.state.posts, 0);
  }
});

test('a Shelf adapter cannot publish a receipt without a successful dispatch checkpoint', async t => {
  const f = await fixture(t);
  f.deps.shelf.commitEntry = async () => ({ projectId: 'physical', revision: '18' });
  await assert.rejects(f.run(), pending);
  assert.equal(f.state.posts, 0);
  assert.equal((await f.versions()).length, 1);
  assert.equal(f.failures[0]?.outcome, 'unknown');
});
